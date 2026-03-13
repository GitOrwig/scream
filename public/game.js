// ============================================================
// SCREAM - Multiplayer Horror Game
// ============================================================

const socket = io();

// Game state
let myRole = null;
let myId = null;
let roomCode = null;
let tasks = [];
let nearbyTask = null;
let taskProgress = 0;
let isDoingTask = false;
let attackCooldown = 0;
let victimHealth = 100;
let gameActive = false;
let opponent = null;

// Three.js
let scene, camera, renderer, clock;
let moveForward = false, moveBackward = false, moveLeft = false, moveRight = false;
let isSprinting = false;
let yaw = 0, pitch = 0;
let isPointerLocked = false;
let playerHeight = 4;
let velocity = new THREE.Vector3();

// Objects
let houseMeshes = [];
let taskMarkers = {};
let opponentMesh = null;
let knifeMesh = null;
let minimapCtx = null;

// ============================================================
// MENU LOGIC
// ============================================================

document.getElementById('btnCreate').onclick = () => {
  const name = document.getElementById('playerName').value.trim() || 'Player';
  socket.emit('createRoom', name);
};

document.getElementById('btnJoin').onclick = () => {
  document.getElementById('joinSection').style.display = 'block';
};

document.getElementById('btnJoinRoom').onclick = () => {
  const name = document.getElementById('playerName').value.trim() || 'Player';
  const code = document.getElementById('roomCodeInput').value.trim();
  if (!code) return;
  socket.emit('joinRoom', { code, playerName: name });
};

document.getElementById('btnReady').onclick = () => {
  socket.emit('toggleReady');
};

document.getElementById('btnPlayAgain').onclick = () => {
  socket.emit('playAgain');
};

window.selectRole = (role) => {
  socket.emit('selectRole', role);
};

// Socket events - Menu/Lobby
socket.on('roomCreated', (data) => {
  myId = data.playerId;
  roomCode = data.code;
  showLobby();
});

socket.on('roomJoined', (data) => {
  myId = data.playerId;
  roomCode = data.code;
  showLobby();
});

socket.on('error', (msg) => {
  document.getElementById('errorMsg').textContent = msg;
  setTimeout(() => document.getElementById('errorMsg').textContent = '', 3000);
});

socket.on('lobbyUpdate', (data) => {
  document.getElementById('lobbyCode').textContent = data.code;
  const cardsDiv = document.getElementById('playerCards');
  cardsDiv.innerHTML = '';
  data.players.forEach(p => {
    const card = document.createElement('div');
    card.className = 'player-card' + (p.ready ? ' ready' : '');
    const roleText = p.role === 'killer' ? 'GHOSTFACE' : p.role === 'victim' ? 'VICTIM' : '???';
    card.innerHTML = `<span class="player-name">${escapeHtml(p.name)}</span><span style="color:${p.role === 'killer' ? '#cc0000' : p.role === 'victim' ? '#4488ff' : '#555'}">${roleText}</span>`;
    cardsDiv.appendChild(card);
  });

  // Update role buttons
  const me = data.players.find(p => p.id === myId);
  document.getElementById('btnKiller').className = 'role-btn' + (me && me.role === 'killer' ? ' selected-killer' : '');
  document.getElementById('btnVictim').className = 'role-btn' + (me && me.role === 'victim' ? ' selected-victim' : '');

  const allReady = data.players.length === 2 && data.players.every(p => p.ready && p.role);
  document.getElementById('waitingMsg').textContent =
    data.players.length < 2 ? 'WAITING FOR ANOTHER PLAYER...' :
    !data.players.every(p => p.role) ? 'BOTH PLAYERS MUST SELECT A ROLE' :
    !allReady ? 'PRESS READY WHEN PREPARED' :
    'STARTING...';
});

socket.on('gameStart', (data) => {
  myRole = data.roles[myId];
  tasks = data.tasks.map(t => ({ ...t, completed: false }));
  victimHealth = 100;
  gameActive = true;
  attackCooldown = 0;
  taskProgress = 0;
  isDoingTask = false;
  nearbyTask = null;
  showGame();
});

socket.on('backToLobby', () => {
  gameActive = false;
  document.getElementById('gameOver').style.display = 'none';
  document.getElementById('gameContainer').style.display = 'none';
  document.getElementById('lobby').style.display = 'flex';
  if (document.pointerLockElement) document.exitPointerLock();
});

// In-game socket events
socket.on('opponentMove', (data) => {
  if (opponentMesh) {
    opponentMesh.position.set(data.x, data.y + 4, data.z);
    opponentMesh.rotation.y = data.ry || 0;
  }
});

socket.on('attackHit', (data) => {
  victimHealth = data.health;
  document.getElementById('healthBar').style.width = Math.max(0, victimHealth) + '%';
  if (myRole === 'victim') {
    const overlay = document.getElementById('bloodOverlay');
    overlay.classList.add('hit');
    setTimeout(() => overlay.classList.remove('hit'), 400);
  }
});

socket.on('attackMiss', () => {
  // visual feedback for miss
});

socket.on('taskCompleted', (data) => {
  const task = tasks.find(t => t.id === data.taskId);
  if (task) task.completed = true;
  document.getElementById('taskCounter').textContent = `TASKS: ${data.completedCount} / ${data.total}`;
  updateTaskList();
  isDoingTask = false;
  taskProgress = 0;
});

socket.on('gameOver', (data) => {
  gameActive = false;
  const overlay = document.getElementById('gameOver');
  overlay.style.display = 'flex';
  const title = document.getElementById('gameOverTitle');
  if (data.winner === 'killer') {
    title.textContent = 'GHOSTFACE WINS';
    title.className = 'winner-killer';
  } else if (data.winner === 'victim') {
    title.textContent = 'VICTIM ESCAPES';
    title.className = 'winner-victim';
  } else {
    title.textContent = 'GAME OVER';
    title.className = '';
  }
  document.getElementById('gameOverReason').textContent = data.reason;
  if (document.pointerLockElement) document.exitPointerLock();
});

// ============================================================
// SCREEN MANAGEMENT
// ============================================================

function showLobby() {
  document.getElementById('menu').style.display = 'none';
  document.getElementById('lobby').style.display = 'flex';
}

function showGame() {
  document.getElementById('lobby').style.display = 'none';
  document.getElementById('gameContainer').style.display = 'block';
  document.getElementById('gameOver').style.display = 'none';

  // Set role display
  const rd = document.getElementById('roleDisplay');
  if (myRole === 'killer') {
    rd.textContent = 'GHOSTFACE';
    rd.className = 'role-display role-killer';
  } else {
    rd.textContent = 'VICTIM';
    rd.className = 'role-display role-victim';
  }

  document.getElementById('healthBar').style.width = '100%';
  document.getElementById('taskCounter').textContent = `TASKS: 0 / ${tasks.length}`;
  updateTaskList();
  initGame();
}

// ============================================================
// THREE.JS GAME SETUP
// ============================================================

function initGame() {
  const canvas = document.getElementById('gameCanvas');

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050508);
  scene.fog = new THREE.FogExp2(0x050508, 0.015);

  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, playerHeight, 0);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.4;

  clock = new THREE.Clock();

  // Lighting - very dark and moody
  const ambient = new THREE.AmbientLight(0x111122, 0.3);
  scene.add(ambient);

  // Moonlight from outside
  const moonlight = new THREE.DirectionalLight(0x4466aa, 0.3);
  moonlight.position.set(20, 30, -10);
  moonlight.castShadow = true;
  scene.add(moonlight);

  buildHouse();
  createTaskMarkers();
  createOpponent();
  if (myRole === 'killer') createKnife();

  // Minimap
  minimapCtx = document.getElementById('minimapCanvas').getContext('2d');

  // Input
  setupInput(canvas);

  // Start position
  if (myRole === 'killer') {
    camera.position.set(30, playerHeight, 30);
  } else {
    camera.position.set(0, playerHeight, 0);
  }

  // Game loop
  animate();
}

// ============================================================
// BUILD THE HOUSE
// ============================================================

function buildHouse() {
  houseMeshes = [];

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a1a0a, roughness: 0.9 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x1a0f05, roughness: 0.95 });
  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0x151510, roughness: 0.9 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 1 });

  // Floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 8;
  scene.add(ceiling);

  // Outer walls
  const wallH = 8;
  const walls = [
    { w: 50, h: wallH, d: 0.5, x: 0, y: wallH / 2, z: -25 },   // North
    { w: 50, h: wallH, d: 0.5, x: 0, y: wallH / 2, z: 25 },    // South
    { w: 0.5, h: wallH, d: 50, x: -25, y: wallH / 2, z: 0 },   // West
    { w: 0.5, h: wallH, d: 50, x: 25, y: wallH / 2, z: 0 },    // East
  ];

  walls.forEach(w => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), wallMat);
    mesh.position.set(w.x, w.y, w.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    houseMeshes.push(mesh);
  });

  // Interior walls - create rooms
  const interiorWalls = [
    // Living room / hallway divider
    { w: 20, h: wallH, d: 0.3, x: -5, y: wallH / 2, z: -8 },
    // Kitchen divider
    { w: 0.3, h: wallH, d: 16, x: 8, y: wallH / 2, z: -17 },
    // Bedroom wall
    { w: 15, h: wallH, d: 0.3, x: -17, y: wallH / 2, z: 8 },
    // Bathroom wall
    { w: 0.3, h: wallH, d: 12, x: -10, y: wallH / 2, z: 14 },
    // Hallway to back
    { w: 12, h: wallH, d: 0.3, x: 5, y: wallH / 2, z: 8 },
  ];

  interiorWalls.forEach(w => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), wallMat);
    mesh.position.set(w.x, w.y, w.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    houseMeshes.push(mesh);
  });

  // Furniture (simple boxes for collision and atmosphere)
  const furnitureMat = new THREE.MeshStandardMaterial({ color: 0x1a1209, roughness: 0.8 });
  const furniture = [
    // Living room couch
    { w: 6, h: 2.5, d: 3, x: -15, y: 1.25, z: -2 },
    // Kitchen table
    { w: 4, h: 2, d: 3, x: 15, y: 1, z: -18 },
    // Bed
    { w: 5, h: 2, d: 6, x: -18, y: 1, z: 15 },
    // Desk
    { w: 4, h: 2, d: 2, x: 15, y: 1, z: 10 },
    // Bookshelf
    { w: 1, h: 6, d: 4, x: -24, y: 3, z: -15 },
    // TV stand
    { w: 6, h: 1.5, d: 1.5, x: -15, y: 0.75, z: -7 },
    // Kitchen counter
    { w: 2, h: 2.5, d: 8, x: 9, y: 1.25, z: -20 },
    // Dining chairs
    { w: 1.2, h: 2, d: 1.2, x: 13, y: 1, z: -17 },
    { w: 1.2, h: 2, d: 1.2, x: 17, y: 1, z: -17 },
    { w: 1.2, h: 2, d: 1.2, x: 13, y: 1, z: -19 },
    { w: 1.2, h: 2, d: 1.2, x: 17, y: 1, z: -19 },
    // Bathroom fixtures
    { w: 2, h: 2, d: 2, x: -18, y: 1, z: 22 },  // toilet area
    { w: 3, h: 2.5, d: 1.5, x: -14, y: 1.25, z: 24 }, // sink/vanity
  ];

  furniture.forEach(f => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(f.w, f.h, f.d), furnitureMat);
    mesh.position.set(f.x, f.y, f.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    houseMeshes.push(mesh);
  });

  // Indoor lights - dim, scattered
  const lightPositions = [
    { x: -15, y: 7, z: 0, color: 0xffaa44, intensity: 0.4 },   // Living room
    { x: 15, y: 7, z: -16, color: 0xffcc66, intensity: 0.3 },   // Kitchen
    { x: -18, y: 7, z: 15, color: 0x4444ff, intensity: 0.15 },   // Bedroom (eerie blue)
    { x: 0, y: 7, z: 0, color: 0xff4400, intensity: 0.2 },       // Hallway (red)
    { x: 15, y: 7, z: 10, color: 0xffaa44, intensity: 0.3 },     // Back room
  ];

  lightPositions.forEach(l => {
    const light = new THREE.PointLight(l.color, l.intensity, 25);
    light.position.set(l.x, l.y, l.z);
    light.castShadow = true;
    scene.add(light);

    // Light fixture visual
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.2),
      new THREE.MeshBasicMaterial({ color: l.color })
    );
    bulb.position.copy(light.position);
    scene.add(bulb);
  });

  // Flickering light in hallway
  const flickerLight = new THREE.PointLight(0xff2200, 0.4, 15);
  flickerLight.position.set(5, 7, -5);
  scene.add(flickerLight);
  setInterval(() => {
    flickerLight.intensity = 0.2 + Math.random() * 0.4;
  }, 100);

  // Ground outside (dark)
  const groundOut = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    darkMat
  );
  groundOut.rotation.x = -Math.PI / 2;
  groundOut.position.y = -0.1;
  scene.add(groundOut);
}

// ============================================================
// TASK MARKERS
// ============================================================

function createTaskMarkers() {
  tasks.forEach(task => {
    const group = new THREE.Group();

    // Glowing pillar
    const markerMat = new THREE.MeshBasicMaterial({
      color: task.completed ? 0x00cc00 : 0xffcc00,
      transparent: true,
      opacity: 0.6,
    });
    const marker = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 3, 8), markerMat);
    marker.position.y = 1.5;
    group.add(marker);

    // Floating icon
    const iconMat = new THREE.MeshBasicMaterial({
      color: 0xffcc00,
      transparent: true,
      opacity: 0.8,
    });
    const icon = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), iconMat);
    icon.position.y = 4;
    group.add(icon);

    // Point light
    const light = new THREE.PointLight(0xffcc00, 0.5, 10);
    light.position.y = 3;
    group.add(light);

    group.position.set(task.x, 0, task.z);
    scene.add(group);
    taskMarkers[task.id] = { group, marker, icon, light };
  });
}

function updateTaskList() {
  const listDiv = document.getElementById('taskList');
  listDiv.innerHTML = '<h3>TASKS</h3>';
  tasks.forEach(task => {
    const isNear = nearbyTask && nearbyTask.id === task.id;
    const div = document.createElement('div');
    div.className = 'task-item' + (task.completed ? ' completed' : '') + (isNear && !task.completed ? ' nearby' : '');
    div.innerHTML = `<span class="dot"></span>${task.name}`;
    listDiv.appendChild(div);

    // Update marker visuals
    const m = taskMarkers[task.id];
    if (m) {
      if (task.completed) {
        m.marker.material.color.setHex(0x00cc00);
        m.icon.material.color.setHex(0x00cc00);
        m.light.color.setHex(0x00cc00);
        m.light.intensity = 0.2;
      }
    }
  });
}

// ============================================================
// OPPONENT CHARACTER
// ============================================================

function createOpponent() {
  const group = new THREE.Group();

  if (myRole === 'victim') {
    // I'm victim, so opponent is Ghostface
    // Body - black robe
    const robeMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.5, 5, 8), robeMat);
    body.position.y = 2.5;
    group.add(body);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.8, 8, 8), robeMat);
    head.position.y = 5.5;
    group.add(head);

    // Ghost mask - white face
    const maskMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.3 });
    const mask = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), maskMat);
    mask.position.set(0, 5.5, 0.3);
    mask.scale.set(0.9, 1.2, 0.6);
    group.add(mask);

    // Eyes - black hollows
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.15), eyeMat);
    eyeL.position.set(-0.25, 5.7, 0.7);
    group.add(eyeL);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.15), eyeMat);
    eyeR.position.set(0.25, 5.7, 0.7);
    group.add(eyeR);

    // Mouth - elongated scream shape
    const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.5, 8), eyeMat);
    mouth.position.set(0, 5.1, 0.7);
    group.add(mouth);

    // Knife
    const knifeBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 1.5, 0.3),
      new THREE.MeshStandardMaterial({ color: 0xaaaaaa, metalness: 0.9, roughness: 0.2 })
    );
    knifeBlade.position.set(1.2, 4, 0.5);
    knifeBlade.rotation.z = -0.3;
    group.add(knifeBlade);
    const knifeHandle = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.6, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x222222 })
    );
    knifeHandle.position.set(1.1, 3, 0.5);
    group.add(knifeHandle);

    // Ghostface red glow
    const glow = new THREE.PointLight(0xff0000, 0.3, 8);
    glow.position.y = 4;
    group.add(glow);
  } else {
    // I'm killer, opponent is victim (normal person)
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc4956a, roughness: 0.8 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x334488, roughness: 0.8 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x222233, roughness: 0.8 });

    // Legs
    const legL = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.5, 6), pantsMat);
    legL.position.set(-0.4, 1.25, 0);
    group.add(legL);
    const legR = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 2.5, 6), pantsMat);
    legR.position.set(0.4, 1.25, 0);
    group.add(legR);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2, 0.8), shirtMat);
    torso.position.y = 3.5;
    group.add(torso);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), skinMat);
    head.position.y = 5.2;
    group.add(head);

    // Hair
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.63, 8, 8), new THREE.MeshStandardMaterial({ color: 0x331100 }));
    hair.position.y = 5.35;
    hair.scale.set(1, 0.7, 1);
    group.add(hair);
  }

  group.position.set(100, 0, 100); // start offscreen
  scene.add(group);
  opponentMesh = group;
}

// ============================================================
// KNIFE FOR KILLER (first person)
// ============================================================

function createKnife() {
  const knifeGroup = new THREE.Group();

  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.6, 0.15),
    new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.9, roughness: 0.1 })
  );
  blade.position.y = 0.3;
  knifeGroup.add(blade);

  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.3, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x111111 })
  );
  handle.position.y = -0.1;
  knifeGroup.add(handle);

  knifeMesh = knifeGroup;
  camera.add(knifeMesh);
  knifeMesh.position.set(0.4, -0.3, -0.6);
  knifeMesh.rotation.set(0.2, 0, -0.3);
  scene.add(camera);
}

// ============================================================
// INPUT
// ============================================================

function setupInput(canvas) {
  canvas.addEventListener('click', () => {
    canvas.requestPointerLock();
  });

  document.addEventListener('pointerlockchange', () => {
    isPointerLocked = !!document.pointerLockElement;
  });

  document.addEventListener('mousemove', (e) => {
    if (!isPointerLocked || !gameActive) return;
    yaw -= e.movementX * 0.002;
    pitch -= e.movementY * 0.002;
    pitch = Math.max(-Math.PI / 2.2, Math.min(Math.PI / 2.2, pitch));
  });

  document.addEventListener('keydown', (e) => {
    if (!gameActive) return;
    switch (e.code) {
      case 'KeyW': moveForward = true; break;
      case 'KeyS': moveBackward = true; break;
      case 'KeyA': moveLeft = true; break;
      case 'KeyD': moveRight = true; break;
      case 'ShiftLeft': case 'ShiftRight': isSprinting = true; break;
      case 'KeyE':
        if (myRole === 'victim' && nearbyTask && !nearbyTask.completed) {
          isDoingTask = true;
        }
        break;
      case 'Space':
        if (myRole === 'killer' && attackCooldown <= 0) {
          attack();
        }
        break;
    }
  });

  document.addEventListener('keyup', (e) => {
    switch (e.code) {
      case 'KeyW': moveForward = false; break;
      case 'KeyS': moveBackward = false; break;
      case 'KeyA': moveLeft = false; break;
      case 'KeyD': moveRight = false; break;
      case 'ShiftLeft': case 'ShiftRight': isSprinting = false; break;
      case 'KeyE': isDoingTask = false; taskProgress = Math.max(0, taskProgress - 0.05); break;
    }
  });

  window.addEventListener('resize', () => {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

// ============================================================
// ATTACK
// ============================================================

function attack() {
  attackCooldown = 1.5;
  socket.emit('attackAttempt');

  // Knife swing animation
  if (knifeMesh) {
    const origRot = knifeMesh.rotation.z;
    knifeMesh.rotation.z = -1.5;
    setTimeout(() => { if (knifeMesh) knifeMesh.rotation.z = origRot; }, 300);
  }
}

// ============================================================
// COLLISION DETECTION
// ============================================================

function checkCollision(newPos) {
  const margin = 1.0;
  for (const mesh of houseMeshes) {
    const box = new THREE.Box3().setFromObject(mesh);
    box.expandByScalar(0.1);
    const playerBox = new THREE.Box3(
      new THREE.Vector3(newPos.x - margin, newPos.y - playerHeight, newPos.z - margin),
      new THREE.Vector3(newPos.x + margin, newPos.y + 1, newPos.z + margin)
    );
    if (box.intersectsBox(playerBox)) return true;
  }
  return false;
}

// ============================================================
// GAME LOOP
// ============================================================

function animate() {
  requestAnimationFrame(animate);
  if (!gameActive) {
    if (renderer && scene && camera) renderer.render(scene, camera);
    return;
  }

  const delta = clock.getDelta();

  // Camera rotation
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;

  // Movement
  const speed = isSprinting ? 18 : 10;
  const dir = new THREE.Vector3();
  const front = new THREE.Vector3(0, 0, -1).applyQuaternion(
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0))
  );
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0))
  );

  if (moveForward) dir.add(front);
  if (moveBackward) dir.sub(front);
  if (moveRight) dir.add(right);
  if (moveLeft) dir.sub(right);
  if (dir.length() > 0) dir.normalize();

  const newPos = camera.position.clone().add(dir.multiplyScalar(speed * delta));
  newPos.y = playerHeight;

  // Boundary check
  const bound = 24;
  newPos.x = Math.max(-bound, Math.min(bound, newPos.x));
  newPos.z = Math.max(-bound, Math.min(bound, newPos.z));

  if (!checkCollision(newPos)) {
    camera.position.copy(newPos);
  } else {
    // Try sliding along walls
    const slideX = new THREE.Vector3(newPos.x, playerHeight, camera.position.z);
    const slideZ = new THREE.Vector3(camera.position.x, playerHeight, newPos.z);
    if (!checkCollision(slideX)) camera.position.copy(slideX);
    else if (!checkCollision(slideZ)) camera.position.copy(slideZ);
  }

  // Send position to server
  socket.emit('updatePosition', {
    x: camera.position.x,
    y: camera.position.y - playerHeight,
    z: camera.position.z,
  });
  socket.emit('playerMove', {
    x: camera.position.x,
    y: camera.position.y - playerHeight,
    z: camera.position.z,
    ry: yaw,
  });

  // Task proximity check (victim only)
  if (myRole === 'victim') {
    nearbyTask = null;
    let closestDist = Infinity;
    tasks.forEach(task => {
      if (task.completed) return;
      const dx = camera.position.x - task.x;
      const dz = camera.position.z - task.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 5 && dist < closestDist) {
        closestDist = dist;
        nearbyTask = task;
      }
    });

    const prompt = document.getElementById('interactPrompt');
    const progressDiv = document.getElementById('taskProgress');
    if (nearbyTask && !nearbyTask.completed) {
      prompt.style.display = isDoingTask ? 'none' : 'block';
      prompt.textContent = `[E] ${nearbyTask.name}`;

      if (isDoingTask) {
        taskProgress += delta * 0.4; // ~2.5 seconds to complete
        progressDiv.style.display = 'block';
        document.getElementById('taskProgressLabel').textContent = nearbyTask.name.toUpperCase();
        document.getElementById('taskProgressBar').style.width = Math.min(100, taskProgress * 100) + '%';

        if (taskProgress >= 1) {
          socket.emit('completeTask', nearbyTask.id);
          isDoingTask = false;
          taskProgress = 0;
          progressDiv.style.display = 'none';
        }
      } else {
        progressDiv.style.display = 'none';
      }
    } else {
      prompt.style.display = 'none';
      progressDiv.style.display = 'none';
      isDoingTask = false;
    }
    updateTaskList();
  }

  // Attack cooldown
  if (attackCooldown > 0) {
    attackCooldown -= delta;
    const cd = document.getElementById('attackCooldown');
    cd.innerHTML = `<div class="label">ATTACK COOLDOWN: ${Math.max(0, attackCooldown).toFixed(1)}s</div>`;
  } else {
    document.getElementById('attackCooldown').innerHTML =
      myRole === 'killer' ? '<div class="label" style="color:#666">[SPACE] ATTACK</div>' : '';
  }

  // Animate task markers
  const time = Date.now() * 0.001;
  Object.values(taskMarkers).forEach(m => {
    m.icon.position.y = 4 + Math.sin(time * 2) * 0.3;
    m.icon.rotation.y = time;
  });

  // Minimap
  drawMinimap();

  renderer.render(scene, camera);
}

// ============================================================
// MINIMAP
// ============================================================

function drawMinimap() {
  if (!minimapCtx) return;
  const ctx = minimapCtx;
  const size = 150;
  const scale = size / 55;

  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0, 0, size, size);

  // Draw walls
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 1;
  // Outer walls
  const offset = size / 2;
  ctx.strokeRect(offset - 25 * scale, offset - 25 * scale, 50 * scale, 50 * scale);

  // Interior walls (simplified)
  ctx.beginPath();
  ctx.strokeStyle = '#2a2a2a';
  // Horizontal walls
  ctx.moveTo(offset + (-15) * scale, offset + (-8) * scale);
  ctx.lineTo(offset + (5) * scale, offset + (-8) * scale);
  ctx.moveTo(offset + (-25) * scale, offset + (8) * scale);
  ctx.lineTo(offset + (-10) * scale, offset + (8) * scale);
  ctx.moveTo(offset + (-1) * scale, offset + (8) * scale);
  ctx.lineTo(offset + (11) * scale, offset + (8) * scale);
  // Vertical walls
  ctx.moveTo(offset + (8) * scale, offset + (-25) * scale);
  ctx.lineTo(offset + (8) * scale, offset + (-9) * scale);
  ctx.moveTo(offset + (-10) * scale, offset + (8) * scale);
  ctx.lineTo(offset + (-10) * scale, offset + (20) * scale);
  ctx.stroke();

  // Task markers
  tasks.forEach(task => {
    ctx.fillStyle = task.completed ? '#00cc00' : '#ffcc00';
    ctx.beginPath();
    ctx.arc(offset + task.x * scale, offset + task.z * scale, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  // Player (me)
  ctx.fillStyle = myRole === 'killer' ? '#cc0000' : '#4488ff';
  const px = offset + camera.position.x * scale;
  const pz = offset + camera.position.z * scale;
  ctx.beginPath();
  ctx.arc(px, pz, 4, 0, Math.PI * 2);
  ctx.fill();

  // Direction indicator
  ctx.strokeStyle = myRole === 'killer' ? '#cc0000' : '#4488ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px, pz);
  ctx.lineTo(px - Math.sin(yaw) * 8, pz - Math.cos(yaw) * 8);
  ctx.stroke();

  // Opponent (only show if nearby for victim, always for killer)
  if (opponentMesh && opponentMesh.position.x < 90) {
    const ox = offset + opponentMesh.position.x * scale;
    const oz = offset + opponentMesh.position.z * scale;
    const dx = opponentMesh.position.x - camera.position.x;
    const dz = opponentMesh.position.z - camera.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (myRole === 'killer' || dist < 20) {
      ctx.fillStyle = myRole === 'killer' ? '#4488ff' : '#cc0000';
      ctx.beginPath();
      ctx.arc(ox, oz, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ============================================================
// UTILITY
// ============================================================

function escapeHtml(str) {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}
