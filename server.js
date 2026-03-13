const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Game rooms
const rooms = {};

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);
  let currentRoom = null;

  socket.on('createRoom', (playerName) => {
    const code = generateRoomCode();
    rooms[code] = {
      players: [{ id: socket.id, name: playerName, role: null, ready: false }],
      state: 'lobby', // lobby | playing | ended
      gameState: null,
    };
    currentRoom = code;
    socket.join(code);
    socket.emit('roomCreated', { code, playerId: socket.id });
    io.to(code).emit('lobbyUpdate', getLobbyData(code));
  });

  socket.on('joinRoom', ({ code, playerName }) => {
    code = code.toUpperCase();
    const room = rooms[code];
    if (!room) return socket.emit('error', 'Room not found');
    if (room.players.length >= 2) return socket.emit('error', 'Room is full');
    if (room.state !== 'lobby') return socket.emit('error', 'Game already in progress');

    room.players.push({ id: socket.id, name: playerName, role: null, ready: false });
    currentRoom = code;
    socket.join(code);
    socket.emit('roomJoined', { code, playerId: socket.id });
    io.to(code).emit('lobbyUpdate', getLobbyData(code));
  });

  socket.on('selectRole', (role) => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    // Check if someone else already has this role
    const otherHasRole = room.players.some(p => p.id !== socket.id && p.role === role);
    if (otherHasRole) return socket.emit('error', 'Role already taken');

    player.role = role;
    io.to(currentRoom).emit('lobbyUpdate', getLobbyData(currentRoom));
  });

  socket.on('toggleReady', () => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    player.ready = !player.ready;
    io.to(currentRoom).emit('lobbyUpdate', getLobbyData(currentRoom));

    // Check if both players ready with roles
    if (room.players.length === 2 &&
        room.players.every(p => p.ready && p.role) &&
        room.players.some(p => p.role === 'killer') &&
        room.players.some(p => p.role === 'victim')) {
      startGame(currentRoom);
    }
  });

  // In-game events
  socket.on('playerMove', (data) => {
    if (!currentRoom || !rooms[currentRoom]) return;
    socket.to(currentRoom).emit('opponentMove', { id: socket.id, ...data });
  });

  socket.on('attackAttempt', () => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    if (!room.gameState) return;
    const killer = room.players.find(p => p.role === 'killer');
    const victim = room.players.find(p => p.role === 'victim');
    if (socket.id !== killer.id) return;

    const gs = room.gameState;
    const dx = gs.positions[killer.id].x - gs.positions[victim.id].x;
    const dz = gs.positions[killer.id].z - gs.positions[victim.id].z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 3) {
      gs.victimHealth -= 34;
      io.to(currentRoom).emit('attackHit', {
        health: gs.victimHealth,
        attackerPos: gs.positions[killer.id],
      });

      if (gs.victimHealth <= 0) {
        room.state = 'ended';
        io.to(currentRoom).emit('gameOver', { winner: 'killer', reason: 'Ghostface killed the victim!' });
      }
    } else {
      socket.emit('attackMiss');
    }
  });

  socket.on('updatePosition', (pos) => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    if (!room.gameState) return;
    room.gameState.positions[socket.id] = pos;
  });

  socket.on('completeTask', (taskId) => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    if (!room.gameState) return;
    const victim = room.players.find(p => p.role === 'victim');
    if (socket.id !== victim.id) return;

    const task = room.gameState.tasks.find(t => t.id === taskId);
    if (!task || task.completed) return;

    // Check if victim is near the task
    const vPos = room.gameState.positions[victim.id];
    const dx = vPos.x - task.x;
    const dz = vPos.z - task.z;
    if (Math.sqrt(dx * dx + dz * dz) > 5) return;

    task.completed = true;
    const completedCount = room.gameState.tasks.filter(t => t.completed).length;
    io.to(currentRoom).emit('taskCompleted', { taskId, completedCount, total: room.gameState.tasks.length });

    if (completedCount === room.gameState.tasks.length) {
      room.state = 'ended';
      io.to(currentRoom).emit('gameOver', { winner: 'victim', reason: 'The victim completed all tasks and escaped!' });
    }
  });

  socket.on('playAgain', () => {
    if (!currentRoom || !rooms[currentRoom]) return;
    const room = rooms[currentRoom];
    room.state = 'lobby';
    room.gameState = null;
    room.players.forEach(p => { p.ready = false; });
    io.to(currentRoom).emit('backToLobby');
    io.to(currentRoom).emit('lobbyUpdate', getLobbyData(currentRoom));
  });

  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    if (currentRoom && rooms[currentRoom]) {
      const room = rooms[currentRoom];
      room.players = room.players.filter(p => p.id !== socket.id);
      if (room.players.length === 0) {
        delete rooms[currentRoom];
      } else {
        if (room.state === 'playing') {
          room.state = 'ended';
          io.to(currentRoom).emit('gameOver', { winner: null, reason: 'Other player disconnected' });
        }
        io.to(currentRoom).emit('lobbyUpdate', getLobbyData(currentRoom));
      }
    }
  });
});

function getLobbyData(code) {
  const room = rooms[code];
  return {
    code,
    players: room.players.map(p => ({ id: p.id, name: p.name, role: p.role, ready: p.ready })),
  };
}

function startGame(code) {
  const room = rooms[code];
  room.state = 'playing';

  const tasks = [
    { id: 'lock_front', name: 'Lock the front door', x: 0, z: -22, floor: 0 },
    { id: 'close_windows', name: 'Close the windows', x: -18, z: 0, floor: 0 },
    { id: 'call_police', name: 'Call 911', x: 15, z: 10, floor: 0 },
    { id: 'grab_keys', name: 'Grab car keys', x: -10, z: 15, floor: 1 },
    { id: 'check_basement', name: 'Check the basement', x: 5, z: -10, floor: -1 },
  ];

  const killer = room.players.find(p => p.role === 'killer');
  const victim = room.players.find(p => p.role === 'victim');

  room.gameState = {
    tasks: tasks.map(t => ({ ...t, completed: false })),
    positions: {
      [killer.id]: { x: 30, y: 0, z: 30 },
      [victim.id]: { x: 0, y: 0, z: 0 },
    },
    victimHealth: 100,
    startTime: Date.now(),
  };

  io.to(code).emit('gameStart', {
    tasks,
    roles: {
      [killer.id]: 'killer',
      [victim.id]: 'victim',
    },
  });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Scream Horror Game server running on http://localhost:${PORT}`);
});
