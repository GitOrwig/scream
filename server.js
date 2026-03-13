const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// Game state
const rooms = new Map();

function createRoom(code) {
  return {
    code,
    players: [],
    state: 'lobby', // lobby | playing | ended
    tasksCompleted: 0,
    totalTasks: 5,
    ghostfacePos: { x: 20, y: 1.5, z: 20, ry: 0 },
    victimPos: { x: 0, y: 1.5, z: 0, ry: 0 },
    tasks: generateTasks(),
    startTime: null,
    victimHealth: 100,
    ghostfaceCooldown: 0,
  };
}

function generateTasks() {
  const allTasks = [
    { id: 0, name: 'Fix the TV', location: { x: -6, y: 1, z: -8 }, done: false, duration: 3000 },
    { id: 1, name: 'Lock the back door', location: { x: 8, y: 1, z: -12 }, done: false, duration: 2500 },
    { id: 2, name: 'Call 911', location: { x: 5, y: 1, z: 3 }, done: false, duration: 4000 },
    { id: 3, name: 'Find the car keys', location: { x: -8, y: 1, z: 6 }, done: false, duration: 2000 },
    { id: 4, name: 'Board up window', location: { x: 12, y: 1, z: 0 }, done: false, duration: 3500 },
    { id: 5, name: 'Grab the knife', location: { x: -3, y: 1, z: -4 }, done: false, duration: 1500 },
    { id: 6, name: 'Check the basement', location: { x: 0, y: 1, z: 12 }, done: false, duration: 3000 },
  ];
  // Pick 5 random tasks
  const shuffled = allTasks.sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 5).map((t, i) => ({ ...t, id: i }));
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);

  socket.on('createRoom', (playerName) => {
    const code = generateRoomCode();
    const room = createRoom(code);
    room.players.push({ id: socket.id, name: playerName, role: null, ready: false });
    rooms.set(code, room);
    socket.join(code);
    socket.roomCode = code;
    socket.emit('roomCreated', { code, players: room.players });
  });

  socket.on('joinRoom', ({ code, playerName }) => {
    const room = rooms.get(code);
    if (!room) return socket.emit('error', 'Room not found');
    if (room.players.length >= 2) return socket.emit('error', 'Room is full');
    if (room.state !== 'lobby') return socket.emit('error', 'Game already in progress');

    room.players.push({ id: socket.id, name: playerName, role: null, ready: false });
    socket.join(code);
    socket.roomCode = code;
    socket.emit('roomJoined', { code, players: room.players });
    socket.to(code).emit('playerJoined', { players: room.players });
  });

  socket.on('selectRole', (role) => {
    const room = rooms.get(socket.roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    // Check if role is already taken
    const roleTaken = room.players.some(p => p.id !== socket.id && p.role === role);
    if (roleTaken) return socket.emit('error', 'Role already taken by the other player');

    player.role = role;
    io.to(socket.roomCode).emit('rolesUpdated', { players: room.players });
  });

  socket.on('ready', () => {
    const room = rooms.get(socket.roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || !player.role) return;
    player.ready = true;
    io.to(socket.roomCode).emit('rolesUpdated', { players: room.players });

    // Check if both ready
    if (room.players.length === 2 && room.players.every(p => p.ready && p.role)) {
      const roles = room.players.map(p => p.role);
      if (roles.includes('ghostface') && roles.includes('victim')) {
        room.state = 'playing';
        room.startTime = Date.now();
        io.to(socket.roomCode).emit('gameStart', {
          tasks: room.tasks,
          players: room.players,
        });
      }
    }
  });

  socket.on('playerMove', (data) => {
    const room = rooms.get(socket.roomCode);
    if (!room || room.state !== 'playing') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    if (player.role === 'ghostface') {
      room.ghostfacePos = data;
    } else {
      room.victimPos = data;
    }
    socket.to(socket.roomCode).emit('opponentMove', { role: player.role, ...data });
  });

  socket.on('attack', () => {
    const room = rooms.get(socket.roomCode);
    if (!room || room.state !== 'playing') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.role !== 'ghostface') return;

    const now = Date.now();
    if (room.ghostfaceCooldown > now) return;

    const gp = room.ghostfacePos;
    const vp = room.victimPos;
    const dx = gp.x - vp.x;
    const dz = gp.z - vp.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 3.5) {
      room.victimHealth -= 34;
      room.ghostfaceCooldown = now + 1500;
      io.to(socket.roomCode).emit('victimHit', { health: room.victimHealth, attackerPos: gp });

      if (room.victimHealth <= 0) {
        room.state = 'ended';
        io.to(socket.roomCode).emit('gameOver', { winner: 'ghostface', reason: 'Ghostface killed the victim!' });
      }
    } else {
      socket.emit('attackMissed');
    }
  });

  socket.on('startTask', (taskId) => {
    const room = rooms.get(socket.roomCode);
    if (!room || room.state !== 'playing') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.role !== 'victim') return;

    const task = room.tasks[taskId];
    if (!task || task.done) return;

    const vp = room.victimPos;
    const dx = task.location.x - vp.x;
    const dz = task.location.z - vp.z;
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 4) {
      socket.emit('taskStarted', { taskId, duration: task.duration });
    }
  });

  socket.on('completeTask', (taskId) => {
    const room = rooms.get(socket.roomCode);
    if (!room || room.state !== 'playing') return;
    const task = room.tasks[taskId];
    if (!task || task.done) return;

    task.done = true;
    room.tasksCompleted++;
    io.to(socket.roomCode).emit('taskCompleted', { taskId, tasksCompleted: room.tasksCompleted, totalTasks: room.totalTasks });

    if (room.tasksCompleted >= room.totalTasks) {
      room.state = 'ended';
      io.to(socket.roomCode).emit('gameOver', { winner: 'victim', reason: 'The victim completed all tasks and escaped!' });
    }
  });

  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    if (socket.roomCode) {
      const room = rooms.get(socket.roomCode);
      if (room) {
        if (room.state === 'playing') {
          io.to(socket.roomCode).emit('gameOver', { winner: null, reason: 'A player disconnected' });
        }
        room.players = room.players.filter(p => p.id !== socket.id);
        if (room.players.length === 0) {
          rooms.delete(socket.roomCode);
        } else {
          io.to(socket.roomCode).emit('playerLeft', { players: room.players });
        }
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`SCREAM server running on http://localhost:${PORT}`);
  console.log('Share your IP address with your buddy to play together!');
});
