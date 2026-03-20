const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Game state
const lobbies = {};

function createLobby(code) {
  return {
    code,
    players: {},
    state: 'waiting', // waiting, playing, ended
    tasks: generateTasks(),
    completedTasks: [],
    killerPos: { x: 14, y: 1.5, z: 14 },
    victimPos: { x: 0, y: 1.5, z: 0 },
    killerRot: 0,
    victimRot: 0,
    victimHealth: 100,
    killerAttacking: false,
    victimHiding: false,
    startTime: null,
    phoneRinging: false,
    phoneTimer: null,
  };
}

function generateTasks() {
  const allTasks = [
    { id: 'lock_front', name: 'Lock the front door', location: { x: 0, y: 1, z: -14 }, room: 'Entrance Hall' },
    { id: 'lock_back', name: 'Lock the back door', location: { x: 0, y: 1, z: 14 }, room: 'Kitchen' },
    { id: 'close_windows_living', name: 'Close living room windows', location: { x: -10, y: 1, z: -5 }, room: 'Living Room' },
    { id: 'close_windows_bed', name: 'Close bedroom windows', location: { x: 10, y: 1, z: -8 }, room: 'Bedroom' },
    { id: 'get_knife', name: 'Grab a kitchen knife', location: { x: -4, y: 1, z: 10 }, room: 'Kitchen' },
    { id: 'call_police', name: 'Call the police', location: { x: 5, y: 1, z: -5 }, room: 'Office' },
    { id: 'find_keys', name: 'Find car keys', location: { x: -8, y: 1, z: 0 }, room: 'Living Room' },
    { id: 'check_basement', name: 'Check the basement', location: { x: 2, y: -1, z: 8 }, room: 'Basement Stairs' },
    { id: 'barricade_garage', name: 'Barricade the garage', location: { x: 12, y: 1, z: 5 }, room: 'Garage' },
    { id: 'get_flashlight', name: 'Find the flashlight', location: { x: -6, y: 1, z: -10 }, room: 'Hallway Closet' },
    { id: 'answer_phone', name: 'Answer the ringing phone', location: { x: 3, y: 1, z: -3 }, room: 'Living Room' },
    { id: 'turn_on_alarm', name: 'Turn on the house alarm', location: { x: -1, y: 1, z: -13 }, room: 'Entrance Hall' },
  ];
  // Pick 7 random tasks
  const shuffled = allTasks.sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 7);
}

function generateLobbyCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);
  let currentLobby = null;

  socket.on('startBotGame', (playerName) => {
    const code = generateLobbyCode();
    lobbies[code] = createLobby(code);
    lobbies[code].hasBot = true;
    lobbies[code].players[socket.id] = {
      name: playerName,
      role: null,
      ready: false,
    };
    lobbies[code].players['bot'] = {
      name: 'BOT',
      role: null,
      ready: false,
      isBot: true,
    };
    currentLobby = code;
    socket.join(code);
    socket.emit('lobbyCreated', { code, players: lobbies[code].players });
    console.log(`Bot lobby ${code} created by ${playerName}`);
  });

  socket.on('createLobby', (playerName) => {
    const code = generateLobbyCode();
    lobbies[code] = createLobby(code);
    lobbies[code].players[socket.id] = {
      name: playerName,
      role: null,
      ready: false,
    };
    currentLobby = code;
    socket.join(code);
    socket.emit('lobbyCreated', { code, players: lobbies[code].players });
    console.log(`Lobby ${code} created by ${playerName}`);
  });

  socket.on('joinLobby', ({ code, playerName }) => {
    code = code.toUpperCase();
    if (!lobbies[code]) {
      socket.emit('error', 'Lobby not found');
      return;
    }
    if (Object.keys(lobbies[code].players).length >= 2) {
      socket.emit('error', 'Lobby is full');
      return;
    }
    if (lobbies[code].state !== 'waiting') {
      socket.emit('error', 'Game already in progress');
      return;
    }
    lobbies[code].players[socket.id] = {
      name: playerName,
      role: null,
      ready: false,
    };
    currentLobby = code;
    socket.join(code);
    socket.emit('lobbyJoined', { code, players: lobbies[code].players });
    socket.to(code).emit('playerJoined', { id: socket.id, players: lobbies[code].players });
    console.log(`${playerName} joined lobby ${code}`);
  });

  socket.on('selectRole', (role) => {
    if (!currentLobby || !lobbies[currentLobby]) return;
    const lobby = lobbies[currentLobby];
    // Check if role already taken
    const roleTaken = Object.entries(lobby.players).some(
      ([id, p]) => id !== socket.id && p.role === role
    );
    if (roleTaken) {
      socket.emit('error', 'Role already taken');
      return;
    }
    lobby.players[socket.id].role = role;
    // Bot auto-picks the other role
    if (lobby.hasBot && lobby.players['bot']) {
      lobby.players['bot'].role = role === 'killer' ? 'victim' : 'killer';
      lobby.players['bot'].ready = true;
    }
    io.to(currentLobby).emit('rolesUpdated', lobby.players);
  });

  socket.on('ready', () => {
    if (!currentLobby || !lobbies[currentLobby]) return;
    const lobby = lobbies[currentLobby];
    lobby.players[socket.id].ready = true;
    io.to(currentLobby).emit('rolesUpdated', lobby.players);

    // Check if all players ready and roles assigned
    const players = Object.values(lobby.players);
    if (players.length === 2 && players.every((p) => p.ready && p.role)) {
      const hasKiller = players.some((p) => p.role === 'killer');
      const hasVictim = players.some((p) => p.role === 'victim');
      if (hasKiller && hasVictim) {
        lobby.state = 'playing';
        lobby.startTime = Date.now();
        io.to(currentLobby).emit('gameStart', {
          tasks: lobby.tasks,
          players: lobby.players,
        });
        console.log(`Game started in lobby ${currentLobby}`);

        // Start phone ringing events
        schedulePhoneRing(currentLobby);

        // Start bot AI if this is a bot game
        if (lobby.hasBot) {
          startBotAI(currentLobby);
        }
      }
    }
  });

  socket.on('playerMove', (data) => {
    if (!currentLobby || !lobbies[currentLobby]) return;
    const lobby = lobbies[currentLobby];
    if (lobby.state !== 'playing') return;

    const player = lobby.players[socket.id];
    if (!player) return;

    if (player.role === 'killer') {
      lobby.killerPos = data.position;
      lobby.killerRot = data.rotation;
    } else {
      lobby.victimPos = data.position;
      lobby.victimRot = data.rotation;
    }

    socket.to(currentLobby).emit('opponentMove', {
      position: data.position,
      rotation: data.rotation,
      role: player.role,
      sprinting: data.sprinting,
    });
  });

  socket.on('attack', () => {
    if (!currentLobby || !lobbies[currentLobby]) return;
    const lobby = lobbies[currentLobby];
    if (lobby.state !== 'playing') return;

    const player = lobby.players[socket.id];
    if (!player || player.role !== 'killer') return;

    // Check distance to victim
    const dx = lobby.killerPos.x - lobby.victimPos.x;
    const dz = lobby.killerPos.z - lobby.victimPos.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    io.to(currentLobby).emit('killerAttack', { position: lobby.killerPos });

    if (dist < 3.0) {
      lobby.victimHealth -= 34;
      io.to(currentLobby).emit('victimHit', { health: lobby.victimHealth });

      if (lobby.victimHealth <= 0) {
        lobby.state = 'ended';
        io.to(currentLobby).emit('gameOver', { winner: 'killer', reason: 'Ghostface killed the victim!' });
      }
    }
  });

  socket.on('completeTask', (taskId) => {
    if (!currentLobby || !lobbies[currentLobby]) return;
    const lobby = lobbies[currentLobby];
    if (lobby.state !== 'playing') return;

    const player = lobby.players[socket.id];
    if (!player || player.role !== 'victim') return;

    const task = lobby.tasks.find((t) => t.id === taskId);
    if (!task || lobby.completedTasks.includes(taskId)) return;

    // Check distance to task
    const dx = lobby.victimPos.x - task.location.x;
    const dz = lobby.victimPos.z - task.location.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 3.5) {
      lobby.completedTasks.push(taskId);
      io.to(currentLobby).emit('taskCompleted', {
        taskId,
        completedCount: lobby.completedTasks.length,
        totalTasks: lobby.tasks.length,
      });

      if (lobby.completedTasks.length >= lobby.tasks.length) {
        lobby.state = 'ended';
        io.to(currentLobby).emit('gameOver', { winner: 'victim', reason: 'The victim completed all tasks and escaped!' });
      }
    }
  });

  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    if (currentLobby && lobbies[currentLobby]) {
      const lobby = lobbies[currentLobby];
      const playerName = lobby.players[socket.id]?.name || 'Unknown';
      delete lobby.players[socket.id];

      if (Object.keys(lobby.players).length === 0 ||
          (lobby.hasBot && Object.keys(lobby.players).length === 1 && lobby.players['bot'])) {
        if (lobby.phoneTimer) clearTimeout(lobby.phoneTimer);
        if (lobby.botInterval) clearInterval(lobby.botInterval);
        delete lobbies[currentLobby];
        console.log(`Lobby ${currentLobby} deleted (empty)`);
      } else {
        if (lobby.state === 'playing') {
          lobby.state = 'ended';
          io.to(currentLobby).emit('gameOver', {
            winner: 'disconnect',
            reason: `${playerName} disconnected!`,
          });
        }
        io.to(currentLobby).emit('playerLeft', { players: lobby.players });
      }
    }
  });
});

// ============================================================
//  BOT AI
// ============================================================

// Simplified collision walls (must match client-side)
const botWalls = [
  // Outer walls
  { minX: -16, maxX: 16, minZ: -16.3, maxZ: -16 },
  { minX: -16, maxX: 16, minZ: 16, maxZ: 16.3 },
  { minX: -16.3, maxX: -16, minZ: -16, maxZ: 16 },
  { minX: 16, maxX: 16.3, minZ: -16, maxZ: 16 },
  // Interior walls
  { minX: -12, maxX: -4, minZ: -8.15, maxZ: -7.85 },
  { minX: 2, maxX: 8, minZ: -8.15, maxZ: -7.85 },
  { minX: -3.15, maxX: -2.85, minZ: 2, maxZ: 12 },
  { minX: -2, maxX: 8, minZ: 2.85, maxZ: 3.15 },
  { minX: 4.85, maxX: 5.15, minZ: -16, maxZ: -6 },
  { minX: 5.5, maxX: 14.5, minZ: -6.15, maxZ: -5.85 },
  { minX: 1, maxX: 9, minZ: -2.15, maxZ: -1.85 },
  { minX: 1.85, maxX: 2.15, minZ: -8, maxZ: -2 },
  { minX: 7.85, maxX: 8.15, minZ: 2, maxZ: 10 },
  { minX: 8, maxX: 16, minZ: 1.85, maxZ: 2.15 },
  { minX: -1, maxX: 5, minZ: 5.85, maxZ: 6.15 },
  { minX: -1.15, maxX: -0.85, minZ: 6, maxZ: 11 },
];

function botCheckCollision(x, z, radius) {
  for (const w of botWalls) {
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

function startBotAI(lobbyCode) {
  const lobby = lobbies[lobbyCode];
  if (!lobby) return;

  const botRole = lobby.players['bot'].role;
  let botPos = botRole === 'killer'
    ? { x: 14, y: 1.5, z: 14 }
    : { x: 0, y: 1.5, z: 0 };
  let botRot = 0;
  let currentTargetIdx = 0;
  let wanderAngle = Math.random() * Math.PI * 2;
  let stuckTimer = 0;
  let lastPos = { x: botPos.x, z: botPos.z };
  let attackTimer = 0;

  const botInterval = setInterval(() => {
    if (!lobbies[lobbyCode] || lobby.state !== 'playing') {
      clearInterval(botInterval);
      return;
    }

    const speed = 5.5 * 0.05; // speed * tick interval
    const radius = 0.4;

    if (botRole === 'killer') {
      // --- KILLER BOT: chase the victim ---
      const target = lobby.victimPos;
      const dx = target.x - botPos.x;
      const dz = target.z - botPos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);

      // Face the victim
      botRot = Math.atan2(-dx, -dz);

      let moveX, moveZ;
      if (dist > 1.5) {
        // Move toward victim
        const nx = dx / dist;
        const nz = dz / dist;
        moveX = botPos.x + nx * speed;
        moveZ = botPos.z + nz * speed;
      } else {
        moveX = botPos.x;
        moveZ = botPos.z;
      }

      // Check if stuck
      const movedDist = Math.sqrt(
        (botPos.x - lastPos.x) ** 2 + (botPos.z - lastPos.z) ** 2
      );
      if (movedDist < 0.01 && dist > 2) {
        stuckTimer++;
        if (stuckTimer > 5) {
          // Try to go around the wall
          wanderAngle += 0.8;
          moveX = botPos.x + Math.cos(wanderAngle) * speed * 2;
          moveZ = botPos.z + Math.sin(wanderAngle) * speed * 2;
          if (stuckTimer > 15) {
            stuckTimer = 0;
            wanderAngle = Math.random() * Math.PI * 2;
          }
        }
      } else {
        stuckTimer = 0;
      }

      lastPos = { x: botPos.x, z: botPos.z };

      // Collision
      if (!botCheckCollision(moveX, botPos.z, radius)) {
        botPos.x = moveX;
      }
      if (!botCheckCollision(botPos.x, moveZ, radius)) {
        botPos.z = moveZ;
      }

      // Update server state
      lobby.killerPos = { x: botPos.x, y: 1.5, z: botPos.z };
      lobby.killerRot = botRot;

      // Attack if close
      attackTimer -= 0.05;
      if (dist < 3.0 && attackTimer <= 0) {
        attackTimer = 1.5; // slightly slower than human
        io.to(lobbyCode).emit('killerAttack', { position: lobby.killerPos });
        lobby.victimHealth -= 34;
        io.to(lobbyCode).emit('victimHit', { health: lobby.victimHealth });
        if (lobby.victimHealth <= 0) {
          lobby.state = 'ended';
          io.to(lobbyCode).emit('gameOver', { winner: 'killer', reason: 'Ghostface killed the victim!' });
          clearInterval(botInterval);
          return;
        }
      }

      // Broadcast bot movement to the human player
      io.to(lobbyCode).emit('opponentMove', {
        position: { x: botPos.x, y: 1.5, z: botPos.z },
        rotation: botRot,
        role: 'killer',
        sprinting: false,
      });

    } else {
      // --- VICTIM BOT: complete tasks ---
      const incompleteTasks = lobby.tasks.filter(
        (t) => !lobby.completedTasks.includes(t.id)
      );

      if (incompleteTasks.length === 0) {
        clearInterval(botInterval);
        return;
      }

      // Pick nearest uncomplete task
      let bestTask = incompleteTasks[0];
      let bestDist = Infinity;
      for (const task of incompleteTasks) {
        const dx = task.location.x - botPos.x;
        const dz = task.location.z - botPos.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < bestDist) {
          bestDist = d;
          bestTask = task;
        }
      }

      const target = bestTask.location;
      const dx = target.x - botPos.x;
      const dz = target.z - botPos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);

      botRot = Math.atan2(-dx, -dz);

      let moveX = botPos.x;
      let moveZ = botPos.z;

      if (dist > 1.0) {
        const nx = dx / dist;
        const nz = dz / dist;
        moveX = botPos.x + nx * speed;
        moveZ = botPos.z + nz * speed;
      }

      // Stuck detection
      const movedDist = Math.sqrt(
        (botPos.x - lastPos.x) ** 2 + (botPos.z - lastPos.z) ** 2
      );
      if (movedDist < 0.01 && dist > 1.5) {
        stuckTimer++;
        if (stuckTimer > 5) {
          wanderAngle += 0.8;
          moveX = botPos.x + Math.cos(wanderAngle) * speed * 2;
          moveZ = botPos.z + Math.sin(wanderAngle) * speed * 2;
          if (stuckTimer > 15) {
            stuckTimer = 0;
            wanderAngle = Math.random() * Math.PI * 2;
          }
        }
      } else {
        stuckTimer = 0;
      }

      lastPos = { x: botPos.x, z: botPos.z };

      if (!botCheckCollision(moveX, botPos.z, radius)) {
        botPos.x = moveX;
      }
      if (!botCheckCollision(botPos.x, moveZ, radius)) {
        botPos.z = moveZ;
      }

      // Update server state
      lobby.victimPos = { x: botPos.x, y: 1.5, z: botPos.z };
      lobby.victimRot = botRot;

      // Complete task if close enough
      if (dist < 3.5 && !lobby.completedTasks.includes(bestTask.id)) {
        lobby.completedTasks.push(bestTask.id);
        io.to(lobbyCode).emit('taskCompleted', {
          taskId: bestTask.id,
          completedCount: lobby.completedTasks.length,
          totalTasks: lobby.tasks.length,
        });
        if (lobby.completedTasks.length >= lobby.tasks.length) {
          lobby.state = 'ended';
          io.to(lobbyCode).emit('gameOver', { winner: 'victim', reason: 'The victim completed all tasks and escaped!' });
          clearInterval(botInterval);
          return;
        }
      }

      // Broadcast bot movement
      io.to(lobbyCode).emit('opponentMove', {
        position: { x: botPos.x, y: 1.5, z: botPos.z },
        rotation: botRot,
        role: 'victim',
        sprinting: false,
      });
    }
  }, 50); // 20 ticks/sec

  // Store interval so we can clean up
  lobby.botInterval = botInterval;
}

function schedulePhoneRing(lobbyCode) {
  const delay = 20000 + Math.random() * 40000; // 20-60 seconds
  const timer = setTimeout(() => {
    if (!lobbies[lobbyCode] || lobbies[lobbyCode].state !== 'playing') return;
    lobbies[lobbyCode].phoneRinging = true;
    io.to(lobbyCode).emit('phoneRing');
    // Phone stops ringing after 10s
    setTimeout(() => {
      if (lobbies[lobbyCode]) {
        lobbies[lobbyCode].phoneRinging = false;
      }
    }, 10000);
    schedulePhoneRing(lobbyCode);
  }, delay);
  if (lobbies[lobbyCode]) {
    lobbies[lobbyCode].phoneTimer = timer;
  }
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Scream Horror Game running on http://localhost:${PORT}`);
});
