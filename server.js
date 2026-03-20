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
    killerPos: { x: 30, y: 1.5, z: 30 },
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

      if (Object.keys(lobby.players).length === 0) {
        if (lobby.phoneTimer) clearTimeout(lobby.phoneTimer);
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
